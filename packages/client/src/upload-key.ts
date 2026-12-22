/**
 * The retry key of an upload (`Idempotency-Key` on `POST /v1/upload`) and the
 * rules of recovering an upload whose answer was lost: what counts as a lost
 * answer, how long to wait between asks, and the key on the error thrown.
 * `uploads.ts` asks `GET /v1/uploads/by-key/:key` by these rules.
 */
import { IdempotencyKeyReusedError, NodaroError, NotFoundError, UploadInProgressError } from "./errors.js"

/** The shape of an `Idempotency-Key` `POST /v1/upload` takes: 8–200 characters of letters, digits and `_ . : -`. */
export const UPLOAD_KEY_PATTERN = /^[A-Za-z0-9_.:-]{8,200}$/

/**
 * How long an upload whose answer was lost keeps asking
 * `GET /v1/uploads/by-key/:key` what became of it, in total: 2 minutes,
 * counted from the moment the answer was lost. Past it the call throws.
 */
export const UPLOAD_RECOVERY_MAX_MS = 2 * 60_000

/**
 * The waits of that recovery. Internal (not exported from the package), and
 * read at call time so a test can shorten them.
 */
export const UPLOAD_RECOVERY_TIMING = {
  /** The whole recovery ({@link UPLOAD_RECOVERY_MAX_MS}). */
  totalMs: UPLOAD_RECOVERY_MAX_MS,
  /** The wait after `409 upload_in_progress` when the server did not say. */
  defaultWaitMs: 3_000,
  /** The shortest and longest wait a `Retry-After` is held to. */
  minWaitMs: 500,
  maxWaitMs: 30_000,
  /** The wait after an ask that itself got no answer (the network, a gateway). */
  unansweredWaitMs: 2_000,
  /**
   * The most asks in a row answered by a gateway (or cut by the client's
   * timer) before the upload's own failure is thrown. An ask that never
   * reaches the server (a `TypeError`: offline, refused) ends it at once.
   */
  unansweredAsks: 3,
}

/**
 * The caller's key, checked against the server's shape (a malformed one is a
 * `TypeError`, thrown before anything is sent); undefined when it gave none.
 */
export function givenUploadKey(given: string | undefined): string | undefined {
  if (given === undefined) return undefined
  if (typeof given !== "string" || !UPLOAD_KEY_PATTERN.test(given)) throw malformedKey()
  return given
}

/**
 * The key an upload is sent with: the caller's, else a new one, except on a
 * page whose API is on another origin when the deployment's upload limits
 * could not be read. A server older than both the limits route and the
 * `Idempotency-Key` header in its CORS rules would refuse the upload's
 * preflight for the header: such an upload goes without a key, as before
 * (and without recovery). A server that answered the limits allows it.
 */
export function uploadKeyFor(given: string | undefined, baseUrl: string, limitsRead: boolean): string | undefined {
  if (given !== undefined) return given
  return limitsRead || !crossOriginPage(baseUrl) ? newUploadKey() : undefined
}

/** Whether this is a page (it has a `location`) whose API is on another origin. */
function crossOriginPage(baseUrl: string): boolean {
  const here = (globalThis as { location?: { origin?: unknown } }).location?.origin
  if (typeof here !== "string" || baseUrl === "") return false
  try {
    return new URL(baseUrl).origin !== here
  } catch {
    return false
  }
}

export function malformedKey(): TypeError {
  return new TypeError("idempotencyKey must be 8–200 characters of letters, digits, '_', '.', ':' and '-'")
}

/**
 * A new random key: a UUID where the runtime makes one (`crypto.randomUUID`
 * exists only on secure pages), else 16 random bytes in hex, else (no
 * `crypto` at all) the time and `Math.random`.
 */
export function newUploadKey(): string {
  const c = globalThis.crypto as Crypto | undefined
  let id: string | undefined
  try {
    id = c?.randomUUID?.()
  } catch {
    id = undefined
  }
  if (!id && c?.getRandomValues) {
    id = Array.from(c.getRandomValues(new Uint8Array(16)), (v) => v.toString(16).padStart(2, "0")).join("")
  }
  id ??= `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}${Math.random().toString(36).slice(2, 12)}`
  return `sdk-upload-${id}`
}

/**
 * Whether an upload's request ended without an answer it could read: a
 * network failure or a cut connection (`TypeError`, as `fetch` rejects), the
 * SDK's own upload timer (an `AbortError` while the caller's signal is not
 * aborted), an answer whose body could not be read, or a gateway's status
 * (408, or 500 and above) that carried no error of the server's own: the
 * file may still have been stored.
 */
export function answerLost(err: unknown): boolean {
  if (err instanceof TypeError || err instanceof SyntaxError) return true
  if (typeof err === "object" && err !== null && "name" in err) {
    const name = (err as { name?: unknown }).name
    if (name === "AbortError" || name === "TimeoutError") return true
  }
  return (
    err instanceof NodaroError &&
    err.constructor === NodaroError &&
    err.code === "internal_error" &&
    (err.status === 408 || err.status >= 500)
  )
}

/** The wait a `409 upload_in_progress` asks for, held to the recovery's bounds. */
export function retryWait(err: UploadInProgressError): number {
  const timing = UPLOAD_RECOVERY_TIMING
  const sec = err.retryAfterSec
  if (sec === undefined) return timing.defaultWaitMs
  return Math.min(Math.max(sec * 1000, timing.minWaitMs), timing.maxWaitMs)
}

/**
 * `err` with the key it was sent with (`idempotencyKey`, not enumerable, so a
 * logged error does not print it). The caller's own abort reason is theirs
 * and is never changed, nor is a value that cannot hold the property.
 */
export function withKey(err: unknown, key: string, signal: AbortSignal | undefined): unknown {
  if ((typeof err !== "object" && typeof err !== "function") || err === null) return err
  if (signal?.aborted && err === signal.reason) return err
  try {
    Object.defineProperty(err, "idempotencyKey", { value: key, enumerable: false, configurable: true, writable: false })
  } catch {
    // A frozen error keeps its own fields.
  }
  return err
}

/** Waits `ms`, or rejects with `signal`'s reason once it aborts. */
export function abortableSleep(ms: number, signal: AbortSignal | undefined): Promise<void> {
  if (signal?.aborted) return Promise.reject(signal.reason)
  return new Promise<void>((resolve, reject) => {
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(signal!.reason)
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort)
      resolve()
    }, ms)
    signal?.addEventListener("abort", onAbort, { once: true })
  })
}

/**
 * An upload whose answer was lost (`original`), or that was answered
 * `409 upload_in_progress`: asks `ask` (`GET /v1/uploads/by-key/:key`, given
 * the time left) until the file is stored (its result is returned), no file is
 * stored (`original` is thrown, or, after a 409, a `NotFoundError` saying so),
 * {@link UPLOAD_RECOVERY_TIMING} `totalMs` has passed, the ask never reaches
 * the server, or a gateway answered it `unansweredAsks` times in a row (the
 * upload's last failure is thrown). Waits by the server's `Retry-After`
 * between asks. Never sends the file again. Every error it throws carries
 * the key; the caller's abort stops it at once.
 */
export async function recoverUpload<T>(
  key: string,
  original: unknown,
  signal: AbortSignal | undefined,
  ask: (timeoutMs: number) => Promise<T | null>,
): Promise<T> {
  const timing = UPLOAD_RECOVERY_TIMING
  const deadline = Date.now() + timing.totalMs
  let last: unknown = original
  let unanswered = 0
  // A 409 to the upload itself: the first upload is running, so the first ask waits.
  let waitMs = original instanceof UploadInProgressError ? retryWait(original) : 0
  for (;;) {
    if (waitMs > 0) {
      const left = deadline - Date.now()
      if (left <= 0) throw withKey(last, key, signal)
      await abortableSleep(Math.min(waitMs, left), signal)
    }
    const remaining = deadline - Date.now()
    if (remaining <= 0) throw withKey(last, key, signal)
    let found: T | null
    try {
      found = await ask(remaining)
    } catch (err) {
      if (signal?.aborted) throw withKey(err, key, signal)
      if (err instanceof UploadInProgressError) {
        last = err
        unanswered = 0
        waitMs = retryWait(err)
        continue
      }
      // The key carried another file: never that file, and a new key is needed.
      if (err instanceof IdempotencyKeyReusedError) throw withKey(err, key, signal)
      // The ask never reached the server (offline, refused): nothing to wait for.
      if (err instanceof TypeError || err instanceof SyntaxError) throw withKey(last, key, signal)
      // A gateway answered the ask, or it timed out: ask again, a few times, within the bound.
      if (answerLost(err)) {
        if (++unanswered >= timing.unansweredAsks) throw withKey(last, key, signal)
        waitMs = timing.unansweredWaitMs
        continue
      }
      // Any other refusal says nothing about the file: the upload's own failure stands.
      throw withKey(original instanceof UploadInProgressError ? err : original, key, signal)
    }
    if (found !== null) return found
    // Nothing is stored under the key. After a lost answer that is the
    // upload's own failure; after a 409 the first upload has ended without
    // storing the file, which "still running" would no longer say.
    throw withKey(
      original instanceof UploadInProgressError
        ? new NotFoundError("The upload sent earlier with this Idempotency-Key ended without storing the file. Send it again.")
        : original,
      key,
      signal,
    )
  }
}
