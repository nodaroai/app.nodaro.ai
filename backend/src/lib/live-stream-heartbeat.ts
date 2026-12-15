/**
 * The heartbeat of a synchronous streamed LLM call: while a process of ours is
 * still serving the call, its job keeps looking live to the reconcile cron.
 *
 * THE GAP. A stream route stamps its job once, when its call starts
 * (`provider_call_started_at`, kind `anthropic-sync`, through
 * `stampSyncLlmCallStart`), and records what the call cost only when the
 * stream ends. The reconcile cron reads a row whose stamp is older than the
 * kind's threshold (`STALE_THRESHOLD_MS["anthropic-sync"]`) as one whose
 * handler died: it fails the job and settles its hold. Nothing bounds how long
 * a stream may run — its lanes run on the route's own client-disconnect signal,
 * with no total deadline, and the SSE keepalive keeps the client's socket open
 * through any silence — so a long answer, or a long reasoning phase before the
 * first word, would be read as dead and settled under the person reading it.
 * Output is only a proxy for "still served": a model may reason for many
 * minutes and send the stream nothing it shows.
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
 * {@link LIVE_STREAM_START_WAIT_MS}. The invariant: a row
 * carries the heartbeat kind only if the process serving it runs the
 * heartbeat — only this code writes it. The live sweep's return of a
 * cost-unknown hold applies to that kind alone, so a call that started while
 * the setting was off, or that a process without the heartbeat serves, keeps
 * `anthropic-sync`'s cap rule. Everywhere else the two kinds behave alike.
 *
 * THE BEAT. {@link withLiveStreamHeartbeat} runs the call and, while its
 * promise is unsettled in THIS process, refreshes the stamp on a timer every
 * {@link LIVE_STREAM_HEARTBEAT_MS} (`refreshLiveSyncCallStamp`), whether or
 * not any output arrived; the timer is unref'd and stopped in a `finally` when
 * the call ends or throws — whatever the setting. The refresh is a
 * compare-and-set on a live row of either kind (`anthropic-sync` or the
 * watched kind): it never revives a cancelled, finished or held job, never stamps
 * a row that had no stamp, and writes nothing but the stamp — never the
 * billing ledger column or the pre-call marker it can carry. No refresh starts
 * while an earlier one is still open. A failed refresh is logged and ignored:
 * the call's answer or error is handed back unchanged. If the process dies
 * (deploy, OOM, SIGKILL) the beats stop with it, the stamp ages, and the cron
 * reaches the row exactly as before. So with the setting off, the beat is the
 * deliberate difference from before the heartbeat — a live long stream is no
 * longer taken for an abandoned run — beside the awaited setting read above.
 *
 * WHY IT STOPS. A call whose promise never settles would otherwise keep its job
 * — and its reserved hold — looking live for ever. The beats stop at
 * {@link LIVE_STREAM_HEARTBEAT_MAX_MS}, counted from the call's start, and
 * the row then ages into the sweep one threshold later.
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
 *    while its process still answers can have its hold returned: the stamp pin
 *    on the return's flip (`lib/reconcile/sync-sweep.ts`) catches only a beat
 *    that lands before the flip. That residual is the price of the return.
 *  - A cancelled row is no longer refreshed (the compare-and-set), so the
 *    cancelled-hold sweep's grace counts from the last beat before the
 *    cancel — later than the call's start, never earlier.
 *
 * Every streamed LLM call runs inside this
 * (`lib/__tests__/live-stream-heartbeat-sites.test.ts` fails a call site that
 * does not). The non-streaming sync calls do not: each is bounded by its
 * lanes' own timeouts, and the longest of them — `POST /v1/llm/structured`'s
 * retries — is held under the threshold by
 * `lib/reconcile/__tests__/sync-threshold-budget.test.ts` (the others are
 * bounded by their per-lane timeouts, not pinned by a test). They share no
 * point that both knows the job and wraps its call: the call helpers
 * (`spendLlmCall`, `spendLlmStructuredCall`) take no job id and not every
 * route uses them, and the shared steps that know the job
 * (`stampSyncLlmCallStart`, `meterSyncLlmMetered`) run before the call.
 */
import { meteredSweepReturnsUnknownCost } from "./app-settings.js"
import { refreshLiveSyncCallStamp, switchToHeartbeatKind } from "./reconcile/persistence.js"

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
 * The longest the call's start waits — for the setting read and, with the
 * setting on, for its row to be switched to the watched kind — before the call
 * starts anyway: a slow database never holds a stream back. A switch WRITE
 * that lands after the wait still counts from then on; a setting READ that
 * answers after it switches nothing (the call keeps today's rule).
 */
export const LIVE_STREAM_START_WAIT_MS = 2_000

/**
 * The start: read the setting and, only while it is on, switch the row to the
 * watched kind — waiting at most {@link LIVE_STREAM_START_WAIT_MS} for both.
 * The setting off (or its read failing, or answering too late) writes nothing.
 * Never throws.
 */
async function startWatching(jobId: string): Promise<void> {
  let wait: ReturnType<typeof setTimeout> | undefined
  let expired = false
  const waited = new Promise<void>((resolve) => {
    wait = setTimeout(resolve, LIVE_STREAM_START_WAIT_MS)
    wait.unref?.()
  })
  const warn = (err: unknown) => {
    // Both steps catch their own failures; this keeps a future edit of either from ever reaching the call.
    console.warn(`[live-stream-heartbeat] job ${jobId}: could not switch it to the watched kind:`, err instanceof Error ? err.message : err)
  }
  const start = (async () => {
    const on = await Promise.resolve()
      .then(() => meteredSweepReturnsUnknownCost())
      .catch(() => false)
    if (on !== true || expired) return
    await switchToHeartbeatKind(jobId)
  })().catch(warn)
  try {
    await Promise.race([start, waited])
  } finally {
    expired = true
    clearTimeout(wait)
  }
}

/**
 * Run a streamed LLM call with its job's heartbeat (see the module comment):
 * a timer refreshes the job's call stamp every {@link LIVE_STREAM_HEARTBEAT_MS}
 * while `call` is in flight, up to {@link LIVE_STREAM_HEARTBEAT_MAX_MS}, and
 * stops when it settles. Hands back `call`'s answer, or rethrows its error,
 * unchanged.
 */
export async function withLiveStreamHeartbeat<T>(jobId: string, call: () => Promise<T>): Promise<T> {
  await startWatching(jobId)
  const startedAt = Date.now()
  let open = false
  const timer = setInterval(() => {
    try {
      if (Date.now() - startedAt >= LIVE_STREAM_HEARTBEAT_MAX_MS) {
        clearInterval(timer)
        return
      }
      if (open) return
      open = true
      void refreshLiveSyncCallStamp(jobId)
        .catch((err: unknown) => {
          // The refresh catches its own failures; this keeps a future edit of it from ever reaching the call.
          console.warn(`[live-stream-heartbeat] job ${jobId}: refresh failed:`, err instanceof Error ? err.message : err)
        })
        .finally(() => {
          open = false
        })
    } catch (err) {
      open = false
      console.warn(`[live-stream-heartbeat] job ${jobId}: refresh failed:`, err instanceof Error ? err.message : err)
    }
  }, LIVE_STREAM_HEARTBEAT_MS)
  timer.unref?.()
  try {
    return await call()
  } finally {
    clearInterval(timer)
  }
}
