/**
 * The watch of a supplier's text call, for code that does not know whose call it
 * makes: the text client's one door (`lib/llm/lane-call.ts`), and the helpers
 * that go to a supplier around the client for a job of core's own
 * (`lib/photo-label-recovery.ts`, `lib/remix-shot-writer.ts`).
 *
 * The job is the one this request stamped (`lib/sync-call-jobs.ts`); the rules
 * are the heartbeat's (`lib/live-stream-heartbeat.ts`), loaded only when there is
 * a job to watch. A call that serves none — a worker's, a script's, one before
 * any stamp — costs a lookup and never loads the heartbeat, nor the database
 * client and the settings behind it.
 */
import { syncCallJobs } from "./sync-call-jobs.js"

/** Run `call` under the watch of the job it serves, or as it is when it serves none. Hands back its answer, or rethrows its error, unchanged. */
export async function watchSyncLlmCall<T>(call: () => Promise<T>): Promise<T> {
  const jobs = syncCallJobs()
  if (jobs.length === 0) return call()
  const { watchJobs } = await import("./live-stream-heartbeat.js")
  return watchJobs(jobs, call)
}
