/**
 * The heartbeat of a synchronous text call, streamed or not: while a process of
 * ours is still serving the call, its job keeps looking live to the reconcile
 * cron.
 *
 * THE GAP. A text route stamps its job once, when its call starts
 * (`provider_call_started_at`, kind `anthropic-sync`, through
 * `stampSyncLlmCallStart`), and records what the call cost only when the call
 * ends. The reconcile cron reads a row whose stamp is older than the kind's
 * threshold (`STALE_THRESHOLD_MS["anthropic-sync"]`) as one whose handler
 * died: it fails the job and settles its hold. Nothing bounds how long a stream
 * may run — its lanes run on the route's own client-disconnect signal, with no
 * total deadline, and the SSE keepalive keeps the client's socket open through
 * any silence — so a long answer, or a long reasoning phase before the first
 * word, would be read as dead and settled under the person reading it. Output
 * is only a proxy for "still served": a model may reason for many minutes and
 * send the stream nothing it shows. A call that does not stream is bounded by
 * its lanes' own timeouts, so for it the beat matters less than the kind its row
 * carries: what becomes of its credits when its process dies (THE KIND, below).
 *
 * WHERE IT SITS. `watchSyncLlmCall` (`lib/sync-call-watch.ts`) stands at the one
 * door every supplier call of the text client goes through
 * (`lib/llm/lane-call.ts`): streamed or not, each attempt of a structured call,
 * each fallback to a second supplier. It takes no job id. The route's stamp
 * noted the job on the request (`lib/sync-call-jobs.ts`), and the calls that
 * request makes serve it. {@link withLiveStreamHeartbeat} is the same watch for
 * a caller that names its job itself: the streaming routes hold it around their
 * whole stream. Every call of one job, nested, in turn or side by side, shares
 * ONE watch: one timer, one switch of its row.
 * `lib/__tests__/live-stream-heartbeat-sites.test.ts` fails a supplier call that
 * does not go through the door, and a stream outside the wrapper.
 *
 * THE KIND — only while `metered_sweep_return_unknown_cost` is on. The start
 * reads that app setting (a read that fails is off). With it ON, the heartbeat
 * switches the row from `anthropic-sync` to its own kind,
 * `anthropic-sync-heartbeat` (`switchToHeartbeatKind`: one compare-and-set on
 * a live row, the stamp moved to now with it), and the call waits for that at
 * most {@link LIVE_STREAM_START_WAIT_MS}; a switch that fails or is refused
 * (the row was cancelled first) leaves the row as it was. With it OFF (the
 * default) nothing is switched and no write is waited for: the row stays
 * `anthropic-sync`, so analytics, the admin pages and every path keyed on the
 * kind see exactly what they saw before the heartbeat. Either way the start
 * awaits the setting READ: the settings' in-memory copy, which costs at most one
 * read of the settings' version row per process per second, shared by every
 * caller (`app-settings-version.ts`; a version read slower than 1.5 s is given
 * up), and a read of the settings themselves only when they changed or their
 * copy is a minute old — the whole start capped at
 * {@link LIVE_STREAM_START_WAIT_MS}. The invariant: a row carries the
 * heartbeat kind only if the process serving it runs the heartbeat — only this
 * code writes it. The live sweep's return of a cost-unknown hold applies to
 * that kind alone, so a call that started while the setting was off, or that a
 * process without the heartbeat serves, keeps `anthropic-sync`'s cap rule.
 * Everywhere else the two kinds behave alike.
 *
 * IT STAYS FOR THE JOB. An answer changes nothing on the row: a job once
 * switched carries the kind to its end, through every further call (a new stamp
 * of its route writes the plain kind, and the next call switches it again). So
 * when its process dies, what is on record decides its credits, never whether
 * one of its calls had answered. A cost on the row is what the run is charged.
 * With none, nobody can say any more what the run cost, and its hold is
 * returned: a stream that had ended, one ask of a structured call, one of
 * several calls side by side. A process that is alive settles its own run,
 * whatever its row carries.
 *
 * THE BEAT. While a job has a call under way in THIS process, a timer refreshes
 * its stamp every {@link LIVE_STREAM_HEARTBEAT_MS} (`refreshLiveSyncCallStamp`),
 * whether or not any output arrived; the timer is unref'd and stopped in a
 * `finally` when the job's last call ends or throws — whatever the setting. The
 * refresh is a compare-and-set on a live row of either kind (`anthropic-sync`
 * or the watched kind): it never revives a cancelled, finished or held job,
 * never stamps a row that had no stamp, and writes nothing but the stamp —
 * never the billing ledger column or the pre-call marker it can carry. No
 * refresh starts while an earlier one is still open. A failed refresh is logged
 * and ignored: the call's answer or error is handed back unchanged. If the
 * process dies (deploy, OOM, SIGKILL) the beats stop with it, the stamp ages,
 * and the cron reaches the row exactly as before. So with the setting off, the
 * beat is the deliberate difference from before the heartbeat — a live long
 * call is no longer taken for an abandoned run — beside the awaited setting
 * read above.
 *
 * WHY IT STOPS. A call whose promise never settles would otherwise keep its job
 * — and its reserved hold — looking live for ever. The beats stop at
 * {@link LIVE_STREAM_HEARTBEAT_MAX_MS}, counted from the start of the job's
 * first call under way, and the row then ages into the sweep one threshold later.
 *
 * WHAT IS NOT WATCHED (each keeps the rule it has):
 *  - A call without a job, and one outside a request. A worker's text job runs
 *    under `pre-task`: its own heartbeat beats it
 *    (`workers/pre-task-heartbeat.ts`), the queue picks it up again when its
 *    worker dies, and it notes its spend answer by answer.
 *  - A call that does not go through the client: the film pipelines' and the
 *    Copilot's own SDK calls (their jobs never carry this kind), and a private
 *    plugin's calls to a supplier of its own. The two a core route makes for a
 *    job of its own are inside the watch (`lib/photo-label-recovery.ts`,
 *    `lib/remix-shot-writer.ts`).
 *  - The moments between the stamp and the first supplier call (a wait in line,
 *    document reads): the row still carries `anthropic-sync`.
 *
 * WHAT NO BEAT BOUNDS (stated, not padded over):
 *  - A call that is alive but answers nothing — a provider that accepted the
 *    request and went silent — keeps its job live, and its hold reserved,
 *    until the call itself ends (the client leaving aborts it) or the cap.
 *    The credits are held, never spent, for that time.
 *  - The time before the call starts (the route's lane wait, its document
 *    reads) is not beaten: the call's own start stamp and the post-wait
 *    restamp (`restampProviderCallStart`) cover it, as before.
 *  - The time after the call returns — recording the answer, the settle —
 *    is not beaten either; it is short, and the settle runs before the
 *    terminal write.
 *  - A process alive but whose event loop is blocked — or whose refreshes keep
 *    failing — does not beat, and reads as dead once its stamp is older than
 *    the threshold. With `metered_sweep_return_unknown_cost` off that only
 *    charges a cost-unknown hold whole at the attempt cap. With it on, such a
 *    call whose beats stop for longer than the threshold plus the cap's passes
 *    (or than the threshold alone, when its owner cancels it:
 *    `lib/cancel-dead-text-call.ts`) while its process still answers can have
 *    its hold returned: the stamp pin on the return's flip
 *    (`lib/reconcile/sync-sweep.ts`) catches only a write that lands before
 *    the flip. That residual is the price of the return.
 *  - A cancelled row is no longer refreshed (the compare-and-set), so the
 *    cancelled-hold sweep's grace counts from the last beat before the
 *    cancel — later than the call's start, never earlier.
 */
import { meteredSweepReturnsUnknownCost } from "./app-settings.js"
import { refreshLiveSyncCallStamp, switchToHeartbeatKind } from "./reconcile/persistence.js"
import { syncCallJobOf, type SyncCallJob } from "./sync-call-jobs.js"

/**
 * One refresh a minute: well under the 40-minute `anthropic-sync` threshold,
 * so many missed refreshes in a row still leave a live call fresh, while a long
 * call costs one small write a minute.
 */
export const LIVE_STREAM_HEARTBEAT_MS = 60_000

/**
 * Six hours, from the call's start: the longest a call keeps its job looking
 * live. It cannot be used to outlive the sweep: the routes cap an answer at
 * 32,768 output tokens (their `maxTokens` limit, and the highest reasoning
 * floor a model may raise it to), so a stream still running past this cap plus the stale
 * threshold would have to average under about 1.4 tokens a second over the
 * whole of it — far below any lane. And it bounds a call that hangs for ever:
 * its hold is reserved at most this long plus the threshold, then the sweep
 * settles it.
 */
export const LIVE_STREAM_HEARTBEAT_MAX_MS = 6 * 60 * 60_000

/**
 * The longest a call's start waits — for the setting read and, with the setting
 * on, for its row to be switched to the watched kind — before the call starts
 * anyway: a slow database never holds a call back. A switch WRITE that lands
 * after the wait still counts from then on; a setting READ that answers after
 * it switches nothing (the call keeps `anthropic-sync`'s rule).
 */
export const LIVE_STREAM_START_WAIT_MS = 2_000

/** The watch of one job in one request, shared by every call made for it. */
interface Watch {
  readonly job: SyncCallJob
  /** Calls under way now, and when the first of them started (the cap counts from there). */
  open: number
  since: number
  timer: ReturnType<typeof setInterval> | undefined
  /** A refresh is on its way: no second one starts. */
  beating: boolean
  /** The current start, and the stamp of the job it was made for: a call that joins waits for the same one. */
  start: Promise<void>
  startedFor: number
  /** The stamp whose row the switch is known to have moved to the watched kind. */
  switchedFor: number | undefined
}

/** Keyed by the job as its request knows it, so a watch goes with its request. */
const watches = new WeakMap<SyncCallJob, Watch>()

function watchOf(job: SyncCallJob): Watch {
  const known = watches.get(job)
  if (known) return known
  const watch: Watch = {
    job, open: 0, since: 0, timer: undefined, beating: false,
    start: Promise.resolve(), startedFor: -1, switchedFor: undefined,
  }
  watches.set(job, watch)
  return watch
}

const warn = (watch: Watch, what: string, err: unknown): void => {
  console.warn(`[live-stream-heartbeat] job ${watch.job.jobId}: ${what}:`, err instanceof Error ? err.message : err)
}

/**
 * The start: read the setting and, only while it is on, switch the row to the
 * watched kind — waiting at most {@link LIVE_STREAM_START_WAIT_MS} for both.
 * The setting off (or its read failing, or answering too late) writes nothing;
 * nor does a job whose row this watch has switched already. Never throws.
 */
async function startWatching(watch: Watch): Promise<void> {
  const { stamps } = watch.job
  if (watch.switchedFor === stamps) return
  let wait: ReturnType<typeof setTimeout> | undefined
  let expired = false
  const waited = new Promise<void>((resolve) => {
    wait = setTimeout(resolve, LIVE_STREAM_START_WAIT_MS)
    wait.unref?.()
  })
  const start = (async () => {
    const on = await Promise.resolve()
      .then(() => meteredSweepReturnsUnknownCost())
      .catch(() => false)
    if (on !== true || expired) return
    if ((await switchToHeartbeatKind(watch.job.jobId)) === "switched") watch.switchedFor = stamps
    // Both steps catch their own failures; this keeps a future edit of either from ever reaching the call.
  })().catch((err: unknown) => warn(watch, "could not switch it to the watched kind", err))
  try {
    await Promise.race([start, waited])
  } finally {
    expired = true
    clearTimeout(wait)
  }
}

/** Refresh the job's stamp once a minute while a call of it is under way, up to the cap. */
function startBeating(watch: Watch): void {
  const timer = setInterval(() => {
    try {
      if (Date.now() - watch.since >= LIVE_STREAM_HEARTBEAT_MAX_MS) {
        clearInterval(timer)
        return
      }
      if (watch.beating) return
      watch.beating = true
      void refreshLiveSyncCallStamp(watch.job.jobId)
        // The refresh catches its own failures; this keeps a future edit of it from ever reaching the call.
        .catch((err: unknown) => warn(watch, "refresh failed", err))
        .finally(() => { watch.beating = false })
    } catch (err) {
      watch.beating = false
      warn(watch, "refresh failed", err)
    }
  }, LIVE_STREAM_HEARTBEAT_MS)
  timer.unref?.()
  watch.timer = timer
}

/** A call of the job begins: the row is brought under the watched kind (the first call, or one after a new stamp), then beaten. */
async function begin(watch: Watch): Promise<void> {
  if (watch.open++ === 0) {
    watch.since = Date.now()
    watch.startedFor = -1
  }
  if (watch.startedFor !== watch.job.stamps) {
    watch.startedFor = watch.job.stamps
    watch.start = startWatching(watch)
  }
  await watch.start
  if (watch.timer === undefined) startBeating(watch)
}

/** A call of the job ended, whatever its way out: the beats stop with the last one. */
function end(watch: Watch): void {
  if (--watch.open > 0) return
  clearInterval(watch.timer)
  watch.timer = undefined
}

/**
 * Run a supplier's text call under the watch of the jobs it serves (see the
 * module comment). Hands back `call`'s answer, or rethrows its error, unchanged.
 */
export async function watchJobs<T>(jobs: readonly SyncCallJob[], call: () => Promise<T>): Promise<T> {
  const all = jobs.map(watchOf)
  await Promise.all(all.map(begin))
  try {
    return await call()
  } finally {
    all.forEach(end)
  }
}

/**
 * Run a streamed LLM call with its job's heartbeat (see the module comment),
 * for a caller that names its job: from here until `call` settles, the job's
 * stamp is refreshed every {@link LIVE_STREAM_HEARTBEAT_MS}, up to
 * {@link LIVE_STREAM_HEARTBEAT_MAX_MS}. The supplier calls `call` makes share
 * this watch. Hands back `call`'s answer, or rethrows its error, unchanged.
 */
export async function withLiveStreamHeartbeat<T>(jobId: string, call: () => Promise<T>): Promise<T> {
  return watchJobs([syncCallJobOf(jobId)], call)
}
