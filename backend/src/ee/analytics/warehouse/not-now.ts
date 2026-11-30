import { GoogleApiError } from "../../lib/site-analytics/google-api.js"

/**
 * What BigQuery has no room for just now. It takes only so many changes of one
 * table in so many seconds, and a load or a statement it refused for that, or
 * lost to a fault of its own, changed nothing: the same work is started again,
 * as another job. All of ours comes to the same when it is done twice: a row
 * that was loaded twice counts once, and a statement says what is to be there.
 */

/** A job BigQuery started and did not finish; `reason` is its own word for why. */
export class BigQueryJobError extends Error {
  constructor(readonly reason: string, message: string) {
    super(`[warehouse] BigQuery job failed: ${reason}: ${message}`)
    this.name = "BigQueryJobError"
  }
}

const NOT_NOW: ReadonlySet<string> = new Set([
  "rateLimitExceeded", "jobRateLimitExceeded", "backendError", "jobBackendError", "internalError", "jobInternalError",
])
/** The first wait is as long as the stretch BigQuery counts a table's changes over. */
const WAITS_MS: readonly number[] = [10_000, 20_000, 40_000]

/** BigQuery's "not now" in a refused request: the status beside it says something else, as if it were not allowed. */
export function notNowReason(body: unknown): string | undefined {
  const errors = (body as { error?: { errors?: unknown } } | null)?.error?.errors
  const reasons = Array.isArray(errors) ? (errors as readonly ({ reason?: unknown } | null)[]).map((e) => e?.reason) : []
  return reasons.find((r): r is string => typeof r === "string" && NOT_NOW.has(r))
}

const isNotNow = (err: unknown): boolean =>
  (err instanceof BigQueryJobError || err instanceof GoogleApiError) && err.reason !== undefined && NOT_NOW.has(err.reason)

/** Does the work, and again, later and later, while BigQuery says not now. */
export async function whenThereIsRoom<T>(work: () => Promise<T>, sleep: (ms: number) => Promise<void>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await work()
    } catch (err) {
      const wait = isNotNow(err) ? WAITS_MS[attempt] : undefined
      if (wait === undefined) throw err
      await sleep(wait)
    }
  }
}
