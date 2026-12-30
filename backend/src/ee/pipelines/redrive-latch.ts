import type { SupabaseClient } from "@supabase/supabase-js"
import { readPipelineOwner, takenByAnotherInstall, withPipelineOwner } from "./owner.js"

/**
 * Max redrive-latch iterations per worker job. Each iteration is a full drive,
 * so this only bites if re-drive requests arrive faster than drives complete —
 * a runaway guard, not a normal-path limit. On exhaustion we leave the latch set
 * so the next enqueue (or the reconcile-cron backstop) picks it up.
 */
export const MAX_REDRIVE_LOOPS = 25

/**
 * Wraps a pipeline drive in the redrive latch (migration 158:
 * `pipelines.pending_redrive_at`).
 *
 * The lost wake-up: `enqueuePipelineRun` dedupes on a deterministic BullMQ jobId,
 * so a re-drive requested while a drive is already `active` is silently dropped by
 * `add()`; once the active drive finishes, nothing re-triggers the pipeline and it
 * stalls at `status='running'` with no error. `enqueuePipelineRun` now also stamps
 * `pending_redrive_at` before `add()`; here we clear that latch BEFORE each drive
 * (the drive we're about to run covers every request stamped so far) and loop if a
 * newer stamp lands mid-drive — coalescing the dropped `add()` into exactly one
 * more drive instead of losing it.
 *
 * Residual: a request landing between the final latch read and BullMQ removing the
 * completed job can't be made atomic with job removal — the guarded reconcile cron
 * is the backstop for that rare window.
 *
 * A stamp made by ANOTHER install (one that shares the database and has its own
 * queue) is not this drive's to answer: its enqueue moved the film to that
 * install, whose own queue holds the drive it asked for. The loop stops and
 * leaves the latch set for that drive. For the same reason a job that was left
 * in this queue when the film moved (one still waiting, or one handed back
 * after its driver died) drives nothing: the film's owner is read before the
 * first drive. An action taken here records this install before its job is
 * added, so its own drive always passes. An owner that cannot be read is no
 * reason to stop.
 *
 * `drive` is injected (rather than importing `drivePipeline` directly) so this
 * module stays free of the engine's heavy import graph and the loop is unit-testable.
 */
export async function driveWithRedriveLatch(
  supabase: SupabaseClient,
  pipelineId: string,
  drive: () => Promise<void>,
): Promise<void> {
  if (takenByAnotherInstall(await readPipelineOwner(supabase, pipelineId))) {
    console.log(`[pipelines/redrive-latch] ${pipelineId} was continued on another install; its job here drives nothing`)
    return
  }

  for (let i = 0; i < MAX_REDRIVE_LOOPS; i++) {
    // Claim everything stamped so far: clear the latch, then drive.
    await supabase.from("pipelines").update({ pending_redrive_at: null }).eq("id", pipelineId)

    await drive()

    // A request stamped AFTER the clear re-sets the latch → run one more drive.
    const { data } = await withPipelineOwner((named) =>
      supabase
        .from("pipelines")
        .select(named ? "pending_redrive_at, runtime_env" : "pending_redrive_at")
        .eq("id", pipelineId)
        .maybeSingle(),
    )
    const row = data as unknown as { pending_redrive_at?: string | null; runtime_env?: string | null } | null
    if (!row?.pending_redrive_at) return
    if (takenByAnotherInstall(row.runtime_env)) return
  }

  console.warn(
    `[pipelines/redrive-latch] hit MAX_REDRIVE_LOOPS (${MAX_REDRIVE_LOOPS}) for ${pipelineId}; leaving latch set for cron/next enqueue`,
  )
}
