/**
 * A send that may have started paid work at the provider (decided 2026-12-10).
 *
 * A provider call that starts paid work and failed in the network after it may
 * have reached the provider carries the `mayHaveStartedWork` mark
 * (`providers/transport-error.ts`). Running the job again would send the same
 * request again, and the provider may already be making the first one: a
 * second paid task. The worker therefore ends such a job on this attempt —
 * failed and refunded, no BullMQ retry — but only when the job holds nothing a
 * retry would resume from:
 *
 * - no saved provider task: a job whose task id was saved before the failure
 *   (an earlier create that answered) resumes that task on its retry
 *   (`resumesTask` at pickup, or the reconcile), and never re-sends it;
 * - no checkpoint in `output_data`: a job that writes its progress there (the
 *   checkpointed multi-segment jobs) resumes from it and skips what is done.
 *
 * A job type a private plugin serves is never ended here: a plugin keeps its
 * progress where this row does not show it, and decides on its own sends. Its
 * failure takes the queue's retries as it always did.
 *
 * A read that fails answers "holds progress": the job keeps its retries, which
 * is what it had before this rule.
 */
import { supabase } from "../lib/supabase.js"
import { mayHaveStartedProviderWork } from "../lib/network-errors.js"

/** Whether the job's row holds a saved provider task or a checkpoint (or could not be read). */
async function holdsProviderProgress(jobId: string): Promise<boolean> {
  try {
    const { data, error } = await supabase
      .from("jobs")
      .select("provider_task_id, output_data")
      .eq("id", jobId)
      .single()
    if (error || !data) return true
    const row = data as { provider_task_id: string | null; output_data: unknown }
    if (row.provider_task_id) return true
    const output = row.output_data
    if (output === null || output === undefined) return false
    return typeof output !== "object" || Object.keys(output as Record<string, unknown>).length > 0
  } catch {
    return true
  }
}

/**
 * Whether `err` ends the job now: a send that may have started paid work, on a
 * core job type that holds no saved task and no checkpoint. `pluginJob`: the
 * job type is served by a private plugin.
 */
export async function endsOnAmbiguousSend(jobId: string, err: unknown, pluginJob: boolean): Promise<boolean> {
  if (pluginJob || !mayHaveStartedProviderWork(err)) return false
  return !(await holdsProviderProgress(jobId))
}
