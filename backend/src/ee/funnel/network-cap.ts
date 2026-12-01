import { TTL_SECONDS, type StepRedis } from "./step-store.js"

/**
 * The per-network cap of the visitor-step counter. A browser sends the
 * `Origin` of its page, but a sender that is not a browser can send any, and
 * the counter cannot tell it from a visitor: so one network may bring at most
 * NEW_VISITORS_PER_NETWORK_PER_DAY new visitor day-keys a UTC day. A key
 * admitted today goes on counting its other steps; a new one past the cap is
 * held back, counted only as one more held-back visitor-day (the `held_back`
 * mark), so the page can say how many the cap kept out.
 *
 * Redis only, for 48 hours like everything else of the counter:
 *  - `…:v:<key>`, the key's verdict for the day: `pending` while it is being
 *    decided, then `ok` or `held`;
 *  - `…:n:<network tag>`, how many new keys the network brought today, where
 *    the tag is HMAC(day salt, network key) (`underSalt`), so it is gone with
 *    the salt and never links a network from one day to the next.
 *
 * It fails safe: only `ok` counts. A request that meets `pending` (another
 * request of the same key is deciding it, as when a page's first two steps
 * arrive together) reads the verdict again a few times (PENDING_READS, PENDING_WAIT_MS
 * apart; the counting runs after the answer, so no page waits) and counts only
 * once it reads `ok`. One that stays `pending`, turns `held`, or cannot be read
 * counts nothing, so sending a key twice at once cannot slip it past the cap;
 * a key whose counter could not be increased stays `pending` and counts
 * nothing all day. Exactly one request,
 * the one that decided a key `held`, answers `held-now`. Every Redis failure
 * rejects: the caller then counts nothing.
 */
export const NEW_VISITORS_PER_NETWORK_PER_DAY = 50

/** How often, and how far apart, a request that meets `pending` reads the verdict again. */
export const PENDING_READS = 3
export const PENDING_WAIT_MS = 100

export interface AdmitOptions {
  readonly reads?: number
  readonly waitMs?: number
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** `counted`: count the step. `held`: count nothing. `held-now`: this step held the key back; count it once as held back. */
export type Admission = "counted" | "held" | "held-now"

export async function admitVisitor(
  client: StepRedis,
  env: string,
  day: string,
  key: string,
  networkTag: string,
  { reads = PENDING_READS, waitMs = PENDING_WAIT_MS }: AdmitOptions = {},
): Promise<Admission> {
  const prefix = `step:${env}:${day}`
  const verdict = `${prefix}:v:${key}`
  if ((await client.set(verdict, "pending", "EX", TTL_SECONDS, "NX")) !== "OK") {
    let seen = await client.get(verdict)
    for (let i = 0; seen === "pending" && i < reads; i += 1) {
      await pause(waitMs)
      try {
        seen = await client.get(verdict)
      } catch {
        return "held"
      }
    }
    return seen === "ok" ? "counted" : "held"
  }
  // A new key today: one more on its network, with the counter's expiry in the same transaction.
  const counter = `${prefix}:n:${networkTag}`
  const replies = await client.multi().incr(counter).expire(counter, TTL_SECONDS).exec()
  const [failure, value] = replies?.[0] ?? [new Error("the transaction was not run"), null]
  if (failure) throw new Error("the network counter could not be increased")
  const admitted = Number(value) <= NEW_VISITORS_PER_NETWORK_PER_DAY
  await client.set(verdict, admitted ? "ok" : "held", "EX", TTL_SECONDS, "XX")
  return admitted ? "counted" : "held-now"
}
