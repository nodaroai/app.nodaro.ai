/**
 * The job-row writes and the poll of a followed Extend Video's provider task
 * (decided 2026-12-10; the record and who reads it: `extend-sent-task.ts`).
 *
 *  - {@link keepExtendSentRecord}: BEFORE the send, what the rest of the run
 *    needs (and the environment sending it), on the live job. Only a run whose record landed passes the task
 *    hook, so a stored task id always has its record.
 *  - {@link extendTaskHook}: the send's `onTaskCreated` — the generate lane's
 *    own writer (`makeOnTaskCreated`: the task id with its kind and its
 *    call-start stamp), the id also handed to the run (a write that fails
 *    leaves the run as before: its re-pick sends again).
 *  - {@link resumeExtendTask}: a re-picked run's start on its saved task — the
 *    call-start stamp written again (the reconcile's clock restarts), pinned
 *    to that task, and the record read back.
 *  - {@link pollExtendTask}: the saved task polled to its end, for the run's
 *    own poll budget; its result url and what the provider billed for it.
 *  - {@link forgetExtendTask}: a task the provider failed is taken off the job
 *    (back on the `pre-task` sentinel, stamped), so the retry sends afresh — a
 *    failed task is not billed — as the run did before it stored its task.
 */
import { supabase } from "./supabase.js"
import { getRuntimeEnv } from "./runtime-env.js"
import type { ProviderKind } from "./reconcile/types.js"
import { makeOnTaskCreated } from "./reconcile/persistence.js"
import { extendSentRecordOf, withExtendSentRecord, type ExtendSentRecord } from "./extend-sent-task.js"
import { createSanitizedError, pollKieTask } from "../providers/kie/client.js"
import { kieRecoveredCostUsd } from "../providers/kie/billed-cost.js"
import { kieTaskCreditsConsumed } from "../providers/kie/image-cost.js"
import { longRenderPollAttempts } from "../providers/kie/long-render.js"
import { MAX_POLL_ATTEMPTS_VIDEO } from "../providers/kie/poll-delay.js"
import type { ProgressCallback } from "../providers/provider.interface.js"
import type { ProviderCostBasis } from "./job-cost-basis.js"

/** How many times the record's write is tried. */
const WRITE_TRIES = 3

const describe = (err: unknown): string => (err instanceof Error ? err.message : String((err as { message?: unknown } | null)?.message ?? err))

/**
 * Keep `record` on the live job (`status = processing`) before the send, with
 * this process's environment and the time. True when it landed; false when the
 * job is not live, or the write failed after its tries — the caller then passes
 * no task hook and the run goes on as before.
 */
export async function keepExtendSentRecord(jobId: string, sent: Omit<ExtendSentRecord, "env" | "sentAt" | "requeuedAt">): Promise<boolean> {
  const record: ExtendSentRecord = { ...sent, env: getRuntimeEnv(), sentAt: new Date().toISOString() }
  for (let attempt = 1; attempt <= WRITE_TRIES; attempt++) {
    try {
      const { data, error } = await supabase.from("jobs").select("input_data").eq("id", jobId).maybeSingle()
      if (error) throw error
      if (!data) return false
      const { data: written, error: writeError } = await supabase
        .from("jobs")
        .update({ input_data: withExtendSentRecord((data as { input_data?: unknown }).input_data, record) })
        .eq("id", jobId)
        .eq("status", "processing")
        .select("id")
      if (writeError) throw writeError
      return Array.isArray(written) && written.length > 0
    } catch (err) {
      if (attempt >= WRITE_TRIES) {
        console.warn(`[extend] job ${jobId}: what the run needs to resume was not kept (${describe(err)}); its provider task is not stored`)
        return false
      }
    }
  }
  return false
}

/**
 * The send's `onTaskCreated`: `onTask` hears every id first (a resubmit's
 * too), then the generate lane's writer stores it on the job under `kind`.
 */
export function extendTaskHook(jobId: string, kind: ProviderKind, onTask: (taskId: string) => void): (taskId: string) => Promise<void> {
  const store = makeOnTaskCreated(jobId, kind)
  return async (taskId: string) => {
    onTask(taskId)
    await store(taskId)
  }
}

/**
 * A re-picked run's start on its saved task `taskId`: the call-start stamp
 * written again (pinned to that task, best effort), and the record read
 * back. Undefined when the job holds no whole record. Throws when the job
 * cannot be read, so the attempt is retried rather than sending again.
 */
export async function resumeExtendTask(jobId: string, taskId: string): Promise<ExtendSentRecord | undefined> {
  try {
    await supabase.from("jobs").update({ provider_call_started_at: new Date().toISOString() }).eq("id", jobId).eq("provider_task_id", taskId)
  } catch (err) {
    console.warn(`[extend] job ${jobId}: the resumed task's stamp was not written (${describe(err)})`)
  }
  const { data, error } = await supabase.from("jobs").select("input_data").eq("id", jobId).maybeSingle()
  if (error) throw new Error(`Extend: job ${jobId} could not be read to resume its task: ${error.message}`)
  return extendSentRecordOf((data as { input_data?: unknown } | null)?.input_data)
}

/**
 * Poll the saved task `taskId` to its end, for the run's own poll budget (the
 * send's: `longRenderPollAttempts` at the resolution and seconds sent). Its
 * result url, and what the provider billed for it (null when its record
 * states none: the job's column is then left as it is), marked as the
 * provider's own bill when it states one (`costBasis`), so a finish that
 * would otherwise work a cost out keeps the stated one. Throws as the send's
 * poll does: the provider's failure (`isUpstreamKieFailure`), or a task still
 * running past the budget.
 */
export async function pollExtendTask(
  taskId: string,
  record: Pick<ExtendSentRecord, "genModel" | "resolution" | "addedSec">,
  onProgress?: ProgressCallback,
): Promise<{ url: string; cost: number | null; costBasis?: ProviderCostBasis }> {
  const attempts = longRenderPollAttempts(record.genModel, { resolution: record.resolution, duration: record.addedSec }, MAX_POLL_ATTEMPTS_VIDEO)
  const r = await pollKieTask(taskId, attempts, onProgress)
  const url = r.resultJson.resultUrls?.[0] ?? r.resultJson.videoUrl
  if (!url) throw createSanitizedError(`extend task ${taskId} succeeded but no URL found`, "Video generation")
  const cost = kieRecoveredCostUsd(kieTaskCreditsConsumed(r.rawRecordInfo))
  return { url, cost, ...(cost !== null ? { costBasis: "provider_bill" as const } : {}) }
}

/**
 * Take the failed task `taskId` off the live job: no task id, back on the
 * `pre-task` sentinel with a fresh stamp (the dead-send rule reads a stale one
 * as a dead worker). Pinned to that task. Best effort: a write that fails
 * leaves the task, whose re-pick polls it, finds it failed and forgets it then.
 */
export async function forgetExtendTask(jobId: string, taskId: string): Promise<void> {
  try {
    const { error } = await supabase
      .from("jobs")
      .update({ provider_task_id: null, provider_kind: "pre-task", provider_call_started_at: new Date().toISOString() })
      .eq("id", jobId)
      .eq("provider_task_id", taskId)
      .eq("status", "processing")
    if (error) throw error
  } catch (err) {
    console.warn(`[extend] job ${jobId}: the failed task ${taskId} was not taken off the job (${describe(err)})`)
  }
}
