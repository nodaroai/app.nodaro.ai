/**
 * Which jobs the text calls of a request serve.
 *
 * A synchronous text route stamps its job right before its call
 * (`provider_kind = "anthropic-sync"`, `lib/reconcile/persistence.ts`) and then
 * calls a model through helpers that take no job id. The two meet only in the
 * request they share. So the stamp notes its job here, on the request's scope
 * (`currentRequestScope`), and a supplier call of the text client asks here
 * which job it serves (`watchSyncLlmCall`, `lib/sync-call-watch.ts`).
 *
 * A request serves one job, as a rule. In one that stamps several nothing tells
 * whose call a call is, so it counts for every job stamped before it started:
 * each is kept live while it runs.
 *
 * Outside a request (a worker, a cron, a test) and before any stamp there is no
 * job here, and a call is left alone. Pure: no database, no import cycle.
 */
import { currentRequestScope } from "./request-user-scope.js"

/** One job a request stamped. The object is the job's identity within its request: what watches its calls keys its state on it. */
export interface SyncCallJob {
  readonly jobId: string
  /** How often it was stamped. Each stamp writes the plain kind over whatever kind the row carried. */
  stamps: number
}

const jobsByRequest = new WeakMap<object, Map<string, SyncCallJob>>()

const jobsHere = (): Map<string, SyncCallJob> | undefined => {
  const scope = currentRequestScope()
  return scope ? jobsByRequest.get(scope) : undefined
}

/** The request this code runs in stamped `jobId`: its text calls from here on serve that job. Outside a request, nothing. */
export function noteSyncCallJob(jobId: string): void {
  const scope = currentRequestScope()
  if (!scope) return
  const jobs = jobsByRequest.get(scope) ?? new Map<string, SyncCallJob>()
  jobsByRequest.set(scope, jobs)
  const known = jobs.get(jobId)
  if (known) known.stamps++
  else jobs.set(jobId, { jobId, stamps: 1 })
}

/** The jobs a call made now serves: those this request has stamped, none outside one. */
export function syncCallJobs(): readonly SyncCallJob[] {
  return [...(jobsHere()?.values() ?? [])]
}

/** `jobId` as this request knows it, or on its own when nothing noted it here: for a caller that names its job itself. */
export function syncCallJobOf(jobId: string): SyncCallJob {
  return jobsHere()?.get(jobId) ?? { jobId, stamps: 0 }
}
