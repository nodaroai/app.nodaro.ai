/**
 * ONE read of a provider poll loop, with the loop's network rule in one place.
 *
 * A status read is idempotent, so a short network drop must not end a run the
 * provider is still making: the read is missed and the loop polls again. A
 * drop that does not end is a real outage, so the loop gives up after
 * {@link MAX_CONSECUTIVE_POLL_DROPS} drops in a row — any answer from the
 * provider (whatever its status) starts the count again. The loop's own
 * overall bound (its attempt count or deadline) still applies on top.
 *
 * A read's own timeout is missed too, without counting toward the cap: that
 * is how every poll loop treated it before this helper, and a slow answer is
 * not a dropped line.
 *
 * The read is a thunk: the loop keeps its own `providerFetch(...)` call (the
 * send-site and funnel guards read call sites); the helper reads the body too,
 * since a connection cut mid-body (`TypeError("terminated")`) is a drop like
 * any other.
 *
 * Who reads through it: every poll loop in `providers/` paced by the KIE
 * cadence (`kie/poll-delay.ts :: pollDelay`) or by {@link pollPause} — the KIE
 * clients, HeyGen's two render loops, the dubbing wait and fal's queue loop.
 * `__tests__/poll-read-sites.test.ts` holds a file to one read through here
 * for every pause it takes. Not here: Replicate's wait, whose status reads go
 * through the Replicate SDK, which sends a failed read again by itself
 * (`replicate.wait` over its own retrying request).
 */
import { isFetchFailure, isTimeoutError } from "../lib/network-errors.js"
import { ProviderTransportError, isProviderTransportError, type TransportCall } from "./transport-error.js"

/** Drops in a row a poll loop rides out before it gives up (~1–2 minutes at the loops' delays). */
export const MAX_CONSECUTIVE_POLL_DROPS = 10

/** One poll loop's count of drops in a row. Make one per loop with {@link pollDrops}. */
export interface PollDrops {
  inARow: number
}

export function pollDrops(): PollDrops {
  return { inARow: 0 }
}

/**
 * The pause between two reads of a poll loop that has no cadence of its own
 * (the KIE loops pace with `kie/poll-delay.ts :: pollDelay`). None at 0 or
 * less, so a test can run a loop without waiting.
 */
export function pollPause(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve()
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** What a read answers when it was missed: the loop polls again. */
export const POLL_MISSED: unique symbol = Symbol("poll-missed")

/** The provider call a loop reads, as its log lines and its error name it. */
export type PollCall = TransportCall

/**
 * Run one read of a poll loop. Answers the read's value, or {@link POLL_MISSED}
 * when it timed out or the connection dropped (the loop continues). Past the
 * cap of drops in a row, throws the last drop as a `ProviderTransportError`.
 * Any other error is the read's own and is thrown as it is.
 */
export async function pollRead<T>(
  drops: PollDrops,
  call: PollCall,
  read: () => Promise<T>,
  onTimeout?: () => void,
): Promise<T | typeof POLL_MISSED> {
  try {
    const value = await read()
    drops.inARow = 0
    return value
  } catch (err) {
    if (isTimeoutError(err) && !isProviderTransportError(err)) {
      onTimeout?.()
      return POLL_MISSED
    }
    // Only fetch's own failures count (the egress has already typed them; a
    // body cut mid-read is undici's `terminated`): an error the read throws
    // itself is never taken for a drop, whatever its words.
    if (!isProviderTransportError(err) && !isFetchFailure(err)) throw err
    const drop =
      err instanceof ProviderTransportError && !err.createsWork
        ? err
        : new ProviderTransportError(call, err, { createsWork: false })
    drops.inARow++
    if (drops.inARow > MAX_CONSECUTIVE_POLL_DROPS) {
      console.warn(`[poll] ${drop.transportDetails} — ${MAX_CONSECUTIVE_POLL_DROPS} drops in a row, giving up`)
      throw drop
    }
    console.warn(`[poll] ${drop.transportDetails} — polling again (${drops.inARow}/${MAX_CONSECUTIVE_POLL_DROPS} in a row)`)
    return POLL_MISSED
  }
}

/** A status read's answer: its status, and its body when it was ok (an error body is not read, as before). */
export interface PollAnswer {
  ok: boolean
  status: number
  text: string
}

/**
 * {@link pollRead} for the common loop shape: send the status request, read
 * the body of an ok answer as text.
 */
export function pollReadText(
  drops: PollDrops,
  call: PollCall,
  send: () => Promise<Response>,
  onTimeout?: () => void,
): Promise<PollAnswer | typeof POLL_MISSED> {
  return pollRead(
    drops,
    call,
    async () => {
      const res = await send()
      return { ok: res.ok, status: res.status, text: res.ok ? await res.text() : "" }
    },
    onTimeout,
  )
}
